import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { CommunicationsRoom } from "@/features/communications-app/room";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import { modelContextLine } from "@/features/communications-app/model-context";
import { beginHandover, hasHandover } from "@/features/mcp-apps/handover";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { NO_DETAILS } from "./draft-fixtures";

// The room in jsdom: one column (nothing can be measured), the full view, a fake host transport.

const itemId = "019f1000-0000-7000-8000-00000000c001";
const draftId = "019f1000-0000-7000-8000-00000000d001";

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

function summary(version: number, digest: string, by = "assistant") {
  return {
    id: draftId,
    item_id: itemId,
    version,
    state: "editing",
    last_edited_by: by,
    destination: { label: "Anna, e-post", provider: null, account_label: null },
    approval_expires_at: null,
    digest: digest.repeat(64).slice(0, 64),
    body_length: 10,
    closed_at: null,
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-01T08:00:00Z",
  };
}

function row(draft = summary(1, "a"), changedAt = "2026-12-01T09:00:00Z") {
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
    contact_id: null,
    project_id: null,
    task_id: null,
    created_by: "assistant",
    version: 1,
    changed_at: changedAt,
    created_at: "2026-12-01T08:00:00Z",
    draft,
  };
}

const queue = {
  counts,
  items: [row()],
  next_cursor: null,
  poll_cursor: "c0",
  reviews: [],
};

function setup(
  answers: Record<string, (args: Record<string, unknown>) => unknown>,
  initial: object = queue,
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const contexts: string[] = [];
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      const given = args as Record<string, unknown>;
      calls.push({ name, args: given });
      const answer = answers[name];
      if (!answer) return Promise.reject(new HostToolError("not_found"));
      return Promise.resolve(answer(given)) as Promise<never>;
    }),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn((text: string) => {
      contexts.push(text);
      return Promise.resolve();
    }),
  };
  render(
    <CommunicationsRoom
      mode="full"
      initial={initial}
      resultId={1}
      transport={transport}
    />,
  );
  return { calls, contexts };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Communications room", () => {
  it("has the same words in Swedish and English", () => {
    expect(Object.keys(communicationsSv).sort()).toEqual(
      Object.keys(communicationsEn).sort(),
    );
  });

  it("polls from the queue's cursor and never twice at once", async () => {
    let release: (() => void) | undefined;
    const { calls } = setup({
      poll_communications: () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              counts,
              cursor: "c1",
              items: [],
              drafts: [],
              removed: [],
              resync: false,
            });
        }),
    });
    await waitFor(() =>
      expect(
        calls.filter((call) => call.name === "poll_communications"),
      ).toHaveLength(1),
    );
    expect(
      calls.find((call) => call.name === "poll_communications")?.args,
    ).toEqual({ cursor: "c0" });
    // A focus asks for a poll at once, but one is still out: it waits for that one.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(
      calls.filter((call) => call.name === "poll_communications"),
    ).toHaveLength(1);
    await act(() => {
      release?.();
      return Promise.resolve();
    });
    await waitFor(() =>
      expect(
        calls.filter((call) => call.name === "poll_communications"),
      ).toHaveLength(2),
    );
    expect(calls.at(-1)?.args).toEqual({ cursor: "c1" });
  });

  it("keeps the owner's unsaved draft when Claude changes it, and lets the owner take Claude's", async () => {
    const user = userEvent.setup();
    let pollAnswer: unknown = {
      counts,
      cursor: "c1",
      items: [],
      drafts: [],
      removed: [],
      resync: false,
    };
    let itemBody = "Hej Anna";
    let itemDraft = summary(1, "a");
    const { calls, contexts } = setup({
      poll_communications: () => pollAnswer,
      get_communication_item: () => ({
        item: { ...row(itemDraft), note: null },
        drafts: [{ ...itemDraft, ...NO_DETAILS, body: itemBody }],
      }),
      // The save never lands: the owner's text stays unsaved.
      save_communication_draft: () => new Promise(() => undefined),
    });
    await user.click(screen.getByRole("button", { name: /^Svara föreningen/ }));
    await user.click(
      await screen.findByRole("button", { name: /^Svarsutkast:/ }),
    );
    const body = await screen.findByLabelText("Text", {
      selector: "textarea",
    });
    expect(body).toHaveProperty("value", "Hej Anna");
    // Claude rewrites the draft; the next poll says so, and the matter is read again.
    itemDraft = summary(2, "b");
    itemBody = "Claudes text";
    pollAnswer = {
      counts,
      cursor: "c2",
      items: [row(itemDraft, "2026-12-01T09:05:00Z")],
      drafts: [itemDraft],
      removed: [],
      resync: false,
    };
    // The owner types meanwhile, before the save would run.
    await user.type(body, ", tack");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await screen.findByText(
      "Claude har ändrat utkastet",
      {},
      { timeout: 4000 },
    );
    expect(body).toHaveProperty("value", "Hej Anna, tack");
    // The difference stands at once, word by word in Claude's text: the owner's words struck through, Claude's
    // underlined, and both spoken.
    const removed = document.querySelector("del.comm-diff__del");
    const added = document.querySelector("ins.comm-diff__ins");
    expect(removed?.textContent).toContain("Hej Anna, tack");
    expect(removed?.textContent).toContain(communicationsSv.diffRemoved);
    expect(added?.textContent).toContain("Claudes text");
    expect(added?.textContent).toContain(communicationsSv.diffAdded);
    await user.click(screen.getByRole("button", { name: "Ta Claudes" }));
    expect(
      screen.getByLabelText("Text", { selector: "textarea" }),
    ).toHaveProperty("value", "Claudes text");
    // The choice buttons are gone: the focus is on the text, not on nothing.
    expect(document.activeElement).toBe(
      screen.getByLabelText("Text", { selector: "textarea" }),
    );
    // The model is told ids and versions only, never the text.
    expect(contexts.join(" ")).toContain(itemId);
    expect(contexts.join(" ")).not.toContain("Hej Anna");
    expect(calls.some((call) => call.name === "get_communication_item")).toBe(
      true,
    );
  });

  it("gives a resolved matter back to the owner by its ring, and Ångra restores it", async () => {
    const user = userEvent.setup();
    const resolved = {
      ...row(),
      state: "resolved",
      responsibility: "other",
      resolved_at: "2026-12-02T09:00:00Z",
    };
    let version = 1;
    const { calls } = setup({
      get_communications: () => ({ ...queue, items: [resolved] }),
      save_communication_items: () => ({
        items: [
          {
            outcome: "updated",
            item: { ...resolved, state: "open", version: ++version },
          },
        ],
      }),
    });
    await user.click(screen.getByRole("button", { name: /^Lösta/ }));
    await user.click(
      await screen.findByRole("button", {
        name: "Öppna Svara föreningen igen",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Ångra" }));
    const sent = () =>
      calls
        .filter((call) => call.name === "save_communication_items")
        .map((call) => (call.args.items as { changes: unknown }[])[0]?.changes);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()).toEqual([
      { state: "open", responsibility: "me" },
      { state: "resolved", responsibility: "other" },
    ]);
  });

  it("names at most five chosen matters in the model-context line, and counts the rest", () => {
    const ids = Array.from({ length: 7 }, (_, index) => `id-${index}`);
    const line = modelContextLine({
      filter: { states: ["open"] },
      selected: ids,
    });
    expect(line).toContain("7 selected, first 5: id-0, id-1, id-2, id-3, id-4");
    expect(line).not.toContain("id-5");
    expect(line.length).toBeLessThanOrEqual(500);
  });
});

describe("a reply in the trash with its matter", () => {
  it("lets go of what was copied for Claude about it", async () => {
    beginHandover(`reply:${draftId}`, "copied");
    const user = userEvent.setup();
    setup({
      get_communication_item: () => ({
        item: { ...row(), note: null, source_reference: null, context: [] },
        drafts: [
          {
            ...summary(1, "a"),
            state: "approved",
            body: "Hej!",
            ...NO_DETAILS,
          },
        ],
      }),
      move_to_trash: () => ({ version: 2 }),
    });
    await user.click(await screen.findByText("Svara föreningen"));
    await user.click(
      await screen.findByRole("button", { name: "Fler val för ärendet" }),
    );
    expect(hasHandover()).toBe(true);

    await user.click(
      screen.getByRole("button", { name: "Flytta till papperskorgen" }),
    );

    await waitFor(() => expect(hasHandover()).toBe(false));
  });
});

describe("the queue on a phone", () => {
  const many = (count: number, responsibility: string) =>
    Array.from({ length: count }, (_, at) => ({
      ...row(),
      id: `019f1000-0000-7000-8000-00000000c1${String(at).padStart(2, "0")}`,
      title: `Ärende ${at + 1}`,
      responsibility,
      changed_at: `2026-12-01T09:${String(59 - at).padStart(2, "0")}:00Z`,
      draft: null,
    }));

  it("keeps a group unfolded over a matter that is opened and left", async () => {
    const items = many(7, "me");
    setup(
      {
        get_communication_item: () => ({
          item: { ...items[6]!, note: "", source_reference: null },
          drafts: [],
          ...NO_DETAILS,
        }),
      },
      { ...queue, items },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Visa 2 till" }));
    await user.click(screen.getByRole("button", { name: /^Ärende 7/ }));
    await user.click(await screen.findByRole("button", { name: /^Tillbaka/ }));

    expect(screen.getByRole("button", { name: /^Ärende 7/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Visa 2 till" })).toBeNull();
  });

  const opened = () => ({
    item: {
      ...row(),
      draft: undefined,
      note: "",
      source_reference: null,
    },
    drafts: [],
    ...NO_DETAILS,
  });
  const field = () =>
    screen.getByRole<HTMLInputElement>("textbox", {
      name: communicationsSv.newItem,
    });
  const openMatter = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: /^Svara föreningen/ }));
  const back = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: /^Tillbaka/ }));

  it("keeps the title of a new matter while another matter is open, until it is closed", async () => {
    setup({ get_communication_item: opened });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: communicationsSv.newItem }),
    );
    await user.type(field(), "Ring föreningen");

    await openMatter(user);
    await back(user);
    expect(field().value).toBe("Ring föreningen");

    // Escape puts it aside.
    await user.type(field(), "{Escape}");
    await user.click(
      screen.getByRole("button", { name: communicationsSv.newItem }),
    );
    expect(field().value).toBe("");
  });

  it("forgets a title that was saved while another matter was open", async () => {
    let saved: (value: unknown) => void = () => {};
    setup({
      get_communication_item: opened,
      save_communication_items: () =>
        new Promise((resolve) => {
          saved = resolve;
        }),
    });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: communicationsSv.newItem }),
    );
    await user.type(field(), "Ring föreningen{Enter}");
    await openMatter(user);
    // The write is answered while the list is away.
    await act(() => Promise.resolve(saved({ items: [] })));
    await back(user);

    expect(field().value).toBe("");
  });
});
