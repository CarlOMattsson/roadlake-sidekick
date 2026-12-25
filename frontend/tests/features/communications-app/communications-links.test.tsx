import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { weekdaysAfter } from "@/features/communications-app/days";
import { draftRecord } from "./draft-fixtures";
import { CommunicationsRoom } from "@/features/communications-app/room";
import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomTransport } from "@/features/mcp-apps/room-types";

// The matter in the room (design 2026-12-01 §2.3, §2.4): its links as rows, the link sheet with "Ny uppgift", the ⋯
// with Redigera, Ta bort koppling and the trash, the property chips and the answers. A fake host transport answers the
// tools; nothing here is a real Claude or Android host.

const itemId = "019f1000-0000-7000-8000-00000000c001";
const taskId = "019f1000-0000-7000-8000-00000000a001";
const projectId = "019f1000-0000-7000-8000-00000000a003";
const contactId = "019f1000-0000-7000-8000-00000000b001";

const counts = {
  open_total: 1,
  open_by_attention: {
    needs_reply: 1,
    needs_decision: 0,
    needs_follow_up: 0,
    fyi: 0,
    unknown: 0,
  },
  open_by_responsibility: { me: 1, other: 0, shared: 0, unknown: 0 },
  follow_up_due: 0,
  drafts_ready: 0,
  deferred: 0,
  resolved: 0,
};

type Links = {
  contact_id: string | null;
  contact_name: string | null;
  project_id: string | null;
  project_title: string | null;
  task_id: string | null;
  task_title: string | null;
};
const NO_LINKS: Links = {
  contact_id: null,
  contact_name: null,
  project_id: null,
  project_title: null,
  task_id: null,
  task_title: null,
};

function row(
  links: Links,
  version = 1,
  more: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: itemId,
    title: "Svara föreningen",
    has_note: false,
    source_kind: "manual",
    account_label: null,
    last_checked_at: null,
    context_count: 0,
    attention: "needs_reply",
    responsibility: "me",
    state: "open",
    deferred_until: null,
    resolved_at: null,
    follow_up_on: null,
    ...links,
    created_by: "assistant",
    version,
    changed_at: "2026-12-01T09:00:00Z",
    created_at: "2026-12-01T08:00:00Z",
    draft: null,
    ...more,
  };
}

const queue = (links: Links) => ({
  counts,
  items: [row(links)],
  next_cursor: null,
  poll_cursor: "c0",
  reviews: [],
});

/** save_communication_items answering the matter at version 2 with `links` and `more`. */
const saved =
  (links: Links, more: Record<string, unknown> = {}) =>
  () => ({ items: [{ outcome: "updated", item: row(links, 2, more) }] });

type Answer = (args: Record<string, unknown>) => unknown;

async function open(
  links: Links,
  answers: Record<string, Answer> = {},
  options: { tools?: (name: string) => boolean; note?: string | null } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      const given = args as Record<string, unknown>;
      calls.push({ name, args: given });
      const answer = (
        {
          poll_communications: () => ({
            counts,
            cursor: "c1",
            items: [],
            drafts: [],
            removed: [],
            resync: false,
          }),
          get_communication_item: () => ({
            item: { ...row(links), note: options.note ?? null },
            drafts: [],
          }),
          ...answers,
        } as Record<string, Answer | undefined>
      )[name];
      if (!answer) return Promise.reject(new HostToolError("not_found"));
      try {
        return Promise.resolve(answer(given)) as Promise<never>;
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }),
    supportsTool: (name: string) => options.tools?.(name) ?? true,
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
  };
  render(
    <CommunicationsRoom
      mode="full"
      initial={queue(links)}
      resultId={1}
      transport={transport}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    screen.getAllByRole("button", { name: /^Svara föreningen/ })[0]!,
  );
  const matter = await screen.findByRole("article");
  await within(matter).findByRole("button", { name: "Fler val för ärendet" });
  return { calls, user, matter };
}

const saves = (calls: { name: string; args: Record<string, unknown> }[]) =>
  calls.filter((call) => call.name === "save_communication_items");

afterEach(cleanup);

describe("the links of a matter", () => {
  it("shows each link as a row with its title, the kind's name where the server gave none, and no Change or ×", async () => {
    const { matter } = await open({
      ...NO_LINKS,
      task_id: taskId,
      task_title: "Betala hyran",
      contact_id: contactId,
      contact_name: null,
    });
    const list = within(matter).getByRole("list", { name: "Kopplat till" });
    const rows = within(list).getAllByRole("listitem");
    // Who first, then what.
    expect(rows.map((one) => one.textContent)).toEqual([
      "KOKontakt",
      "Betala hyran",
    ]);
    expect(within(matter).queryByRole("button", { name: /^Byt/ })).toBeNull();
    expect(
      within(matter).queryByRole("button", { name: /^Ta bort kopplingen/ }),
    ).toBeNull();
  });

  it("offers one action row to link where there is no link, and none where the host cannot search", async () => {
    const first = await open(NO_LINKS);
    expect(
      within(first.matter).getByRole("button", {
        name: "Koppla person, projekt eller uppgift",
      }),
    ).toBeTruthy();
    cleanup();
    const second = await open(
      NO_LINKS,
      {},
      { tools: (name) => name !== "search" },
    );
    expect(
      within(second.matter).queryByRole("button", {
        name: "Koppla person, projekt eller uppgift",
      }),
    ).toBeNull();
  });

  it("links a picked task from the sheet, says so with Ångra, and Ångra takes the link back off", async () => {
    const { calls, user, matter } = await open(NO_LINKS, {
      search: () => ({
        searched: ["task"],
        tasks: {
          hits: [
            { id: taskId, title: "Betala hyran", status: "todo", version: 1 },
          ],
        },
      }),
      save_communication_items: saved({
        ...NO_LINKS,
        task_id: taskId,
        task_title: "Betala hyran",
      }),
    });
    await user.click(
      within(matter).getByRole("button", {
        name: "Koppla person, projekt eller uppgift",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Uppgift" }));
    await user.type(screen.getByRole("searchbox", { name: "Koppla" }), "hyra");
    const hit = await screen.findByRole("button", { name: /^Betala hyran/ });
    expect(hit.textContent).toContain("Att göra");
    await user.click(hit);
    await waitFor(() =>
      expect(
        within(matter).getByRole("list", { name: "Kopplat till" }).textContent,
      ).toContain("Betala hyran"),
    );
    expect(calls.find((call) => call.name === "search")?.args).toEqual({
      query: "hyra",
      kinds: ["task"],
      limit: 6,
    });
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [
        {
          item_id: itemId,
          expected_version: 1,
          changes: { task_id: taskId },
        },
      ],
    });
    expect(screen.getByText("Kopplad till Betala hyran")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(2));
    expect(saves(calls)[1]?.args).toMatchObject({
      items: [{ item_id: itemId, expected_version: 2, clear: ["task_id"] }],
    });
  });

  it("removes a link from ⋯ by clearing its field", async () => {
    const { calls, user, matter } = await open(
      { ...NO_LINKS, project_id: projectId, project_title: "Budget" },
      { save_communication_items: saved(NO_LINKS) },
    );
    await user.click(
      within(matter).getByRole("button", { name: "Fler val för ärendet" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Ta bort kopplingen till Budget" }),
    );
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [{ item_id: itemId, changes: {}, clear: ["project_id"] }],
    });
    expect(
      await screen.findByText("Kopplingen till Budget borttagen"),
    ).toBeTruthy();
  });

  it("says when nothing matches and when the search fails, and the sheet is left with Escape", async () => {
    let fail = true;
    const { user, matter } = await open(NO_LINKS, {
      search: () => {
        if (fail) throw new HostToolError("internal");
        return { searched: ["contact"], contacts: { hits: [] } };
      },
    });
    await user.click(
      within(matter).getByRole("button", {
        name: "Koppla person, projekt eller uppgift",
      }),
    );
    await user.type(screen.getByRole("searchbox", { name: "Koppla" }), "zz");
    const retry = await screen.findByRole("button", { name: /Försök igen/ });
    fail = false;
    await user.click(retry);
    expect(await screen.findByText("Inget matchar “zz”.")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("makes a Task of the matter with its project and contact and links it, and a failed link is tried again without a second Task", async () => {
    let linkFails = true;
    const linked = {
      ...NO_LINKS,
      project_id: projectId,
      project_title: "Budget",
      contact_id: contactId,
      contact_name: "Anna",
    };
    const { calls, user, matter } = await open(linked, {
      create_task: () => ({ task: { id: taskId, title: "Svara föreningen" } }),
      save_communication_items: () => {
        if (linkFails) throw new HostToolError("internal");
        return saved({ ...linked, task_id: taskId, task_title: "Svara" })();
      },
    });
    await user.click(
      within(matter).getByRole("button", { name: "Fler val för ärendet" }),
    );
    await user.click(screen.getByRole("button", { name: "Koppla …" }));
    await user.click(screen.getByRole("button", { name: "Uppgift" }));
    await user.click(
      screen.getByRole("button", { name: /^Ny uppgift: ”Svara föreningen”/ }),
    );
    expect(
      await screen.findByText(
        "Det gick inte att skapa uppgiften. Försök igen.",
      ),
    ).toBeTruthy();
    linkFails = false;
    await user.click(
      screen.getByRole("button", { name: /^Ny uppgift: ”Svara föreningen”/ }),
    );
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
    const made = calls.filter((call) => call.name === "create_task");
    expect(made).toHaveLength(1);
    expect(made[0]?.args).toMatchObject({
      title: "Svara föreningen",
      project_id: projectId,
      contact_ids: [contactId],
    });
    expect(saves(calls).at(-1)?.args).toMatchObject({
      items: [{ changes: { task_id: taskId } }],
    });
  });
});

describe("the matter's ⋯, chips and answers", () => {
  it("lists Redigera, Koppla, the trash in red and Minne och kontroll, and Redigera saves the title", async () => {
    const { calls, user, matter } = await open(NO_LINKS, {
      save_communication_items: saved(NO_LINKS, { title: "Svara Anna" }),
    });
    await user.click(
      within(matter).getByRole("button", { name: "Fler val för ärendet" }),
    );
    const trash = screen.getByRole("button", {
      name: "Flytta till papperskorgen",
    });
    expect(trash.className).toContain("sk-menu-item--danger");
    expect(screen.getByRole("button", { name: "Koppla …" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Redigera" }));
    const field = screen.getByRole("textbox", { name: "Titel" });
    await user.clear(field);
    await user.type(field, "Svara Anna{Enter}");
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [{ expected_version: 1, changes: { title: "Svara Anna" } }],
    });
    expect(await screen.findByText("Titeln sparades")).toBeTruthy();
  });

  it("moves the matter to the trash and Ångra restores it at the trash version", async () => {
    const { calls, user, matter } = await open(NO_LINKS, {
      move_to_trash: () => ({
        kind: "communication_item",
        record_id: itemId,
        version: 7,
      }),
      restore_from_trash: () => ({
        kind: "communication_item",
        record_id: itemId,
        version: 8,
      }),
    });
    await user.click(
      within(matter).getByRole("button", { name: "Fler val för ärendet" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Flytta till papperskorgen" }),
    );
    expect(
      await screen.findByText("Ärendet ligger i papperskorgen"),
    ).toBeTruthy();
    expect(
      calls.find((call) => call.name === "move_to_trash")?.args,
    ).toMatchObject({
      kind: "communication_item",
      record_id: itemId,
      version: 1,
    });
    await user.click(screen.getByRole("button", { name: "Ångra" }));
    await waitFor(() =>
      expect(
        calls.find((call) => call.name === "restore_from_trash")?.args,
      ).toMatchObject({
        kind: "communication_item",
        record_id: itemId,
        version: 7,
      }),
    );
  });

  it("offers no trash where the host lacks either trash tool", async () => {
    const { user, matter } = await open(
      NO_LINKS,
      {},
      { tools: (name) => name !== "restore_from_trash" },
    );
    await user.click(
      within(matter).getByRole("button", { name: "Fler val för ärendet" }),
    );
    expect(
      screen.queryByRole("button", { name: "Flytta till papperskorgen" }),
    ).toBeNull();
  });

  it("moves the turn to someone else with a follow-up three weekdays on, said with Ångra", async () => {
    const day = weekdaysAfter(3);
    const { calls, user, matter } = await open(NO_LINKS, {
      save_communication_items: saved(NO_LINKS, {
        responsibility: "other",
        follow_up_on: day,
      }),
    });
    await user.click(
      within(matter).getByRole("button", {
        name: "Ändra vem som agerar: På mig",
      }),
    );
    await user.click(screen.getByRole("button", { name: "På någon annan" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [{ changes: { responsibility: "other", follow_up_on: day } }],
    });
    expect(
      await screen.findByText(/^Väntar på andra · följ upp /),
    ).toBeTruthy();
  });

  it("reads the note as text, edits it on a tap and saves it", async () => {
    const { calls, user, matter } = await open(
      NO_LINKS,
      { save_communication_items: saved(NO_LINKS, { has_note: true }) },
      { note: "Föreningen vill ha svar." },
    );
    expect(within(matter).queryByRole("textbox")).toBeNull();
    await user.click(
      within(matter).getByRole("button", { name: "Föreningen vill ha svar." }),
    );
    const field = within(matter).getByRole("textbox", {
      name: "Arbetsanteckning",
    });
    expect(
      within(matter).getByText("Med egna ord. Klistra inte in meddelandetext."),
    ).toBeTruthy();
    await user.type(field, " Före fredag.");
    await user.click(within(matter).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [{ changes: { note: "Föreningen vill ha svar. Före fredag." } }],
    });
  });

  it("says of a resolved matter that nothing is followed up, never that it needs a reply or whose it is", async () => {
    const { matter } = await open(NO_LINKS, {
      get_communication_item: () => ({
        item: {
          ...row(NO_LINKS, 2, {
            state: "resolved",
            resolved_at: "2026-12-15T09:40:00Z",
            responsibility: "other",
            follow_up_on: "2026-12-18",
          }),
          note: null,
        },
        drafts: [],
      }),
    });
    expect(matter.textContent).toContain("Löst 15 dec");
    expect(matter.textContent).toMatch(
      /Ingen uppföljning .*18 dec.* när ärendet är löst\./,
    );
    expect(matter.textContent).not.toMatch(/Behöver svar|På någon annan/);
    expect(
      within(matter).getByRole("button", { name: "Öppna igen" }),
    ).toBeTruthy();
  });

  it("asks what an open matter needs now once its reply is sent, instead of saying that it needs one", async () => {
    const { matter } = await open(NO_LINKS, {
      get_communication_item: () => ({
        item: { ...row(NO_LINKS), note: null },
        drafts: [
          draftRecord({ state: "sent", closed_at: "2026-12-11T09:20:00Z" }),
        ],
      }),
    });
    expect(matter.textContent).not.toContain("Behöver svar");
    expect(
      within(matter).getByRole("button", { name: "Vad behövs nu?" }),
    ).toBeTruthy();
  });

  it("resolves the matter with Löst, the one primary button", async () => {
    const { calls, user, matter } = await open(NO_LINKS, {
      save_communication_items: saved(NO_LINKS, { state: "resolved" }),
    });
    const resolve = within(matter).getByRole("button", { name: "Löst" });
    expect(resolve.className).toContain("sk-btn--primary");
    expect(matter.querySelectorAll(".sk-btn--primary")).toHaveLength(1);
    await user.click(resolve);
    await waitFor(() => expect(saves(calls)).toHaveLength(1));
    expect(saves(calls)[0]?.args).toMatchObject({
      items: [{ changes: { state: "resolved" } }],
    });
    expect(
      await within(matter).findByRole("button", { name: "Öppna igen" }),
    ).toBeTruthy();
  });
});
