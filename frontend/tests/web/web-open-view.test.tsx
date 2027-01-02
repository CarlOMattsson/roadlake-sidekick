import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NavEntry } from "@/features/mcp-apps/nav-state";
import {
  OpenViewContext,
  useOpenViewPart,
  type OpenViewPart,
} from "@/features/mcp-apps/open-view";
import {
  AGAIN_MS,
  CHANGE_DELAY_MS,
  openViewOf,
} from "@/web/open-view-reporter";
import { PageBar } from "@/web/page-bar";
import { OPEN_VIEW_CHOICE, useOpenView } from "@/web/use-open-view";
import { webLabelsFor } from "@/web/web-labels";

const TASK = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

let requests: { method: string; body?: unknown; keepalive?: boolean }[];
let visibility: DocumentVisibilityState;

beforeEach(() => {
  requests = [];
  visibility = "visible";
  localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
    expect(path).toBe("/session/open-view");
    requests.push({
      method: init.method ?? "GET",
      ...(init.body ? { body: JSON.parse(init.body as string) } : {}),
      ...(init.keepalive ? { keepalive: true } : {}),
    });
    return Promise.resolve(new Response(null, { status: 204 }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function hide(hidden: boolean) {
  visibility = hidden ? "hidden" : "visible";
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}

const NONE: readonly string[] = [];
const agenda: NavEntry = { room: "work", view: "root" };

function Room({ part, value }: { part: OpenViewPart; value?: string }) {
  useOpenViewPart(part, value);
  return null;
}

function Page({
  live = true,
  entry = agenda,
  tab = "agenda",
  row,
  marked = NONE,
}: {
  live?: boolean;
  entry?: NavEntry;
  tab?: string;
  row?: string;
  marked?: readonly string[];
}) {
  const { reporter, shared, share } = useOpenView(live);
  reporter.setEntry(entry);
  reporter.setMarked(marked);
  return (
    <OpenViewContext.Provider value={reporter.setPart}>
      <PageBar
        locale="sv"
        onLocale={() => undefined}
        lost={false}
        signOutFailed={false}
        shared={shared}
        onShare={share}
        onAsk={() => undefined}
        onKeys={() => undefined}
        onSignOut={() => undefined}
      />
      <Room part="tab" value={tab} />
      <Room part="row" value={row} />
    </OpenViewContext.Provider>
  );
}

const theSwitch = () =>
  screen.getByRole("switch", { name: webLabelsFor("sv").bar.shares });

describe("what the page says is open", () => {
  it.each<[string, NavEntry, Record<string, string>, object]>([
    [
      "a Task's own layer",
      { room: "work", view: "task", id: TASK },
      { tab: "board" },
      { room: "work", view: "task", object: { kind: "task", id: TASK } },
    ],
    [
      "a Contact opened from the review",
      { room: "contacts", view: "contact", id: TASK },
      {},
      {
        room: "contacts",
        view: "contact",
        object: { kind: "contact", id: TASK },
      },
    ],
    [
      "the review and the Task stood on there",
      { room: "start", view: "triage" },
      { review: TASK, row: OTHER },
      { room: "review", view: "review", object: { kind: "task", id: TASK } },
    ],
    [
      "a list with no Task stood on",
      agenda,
      { tab: "hierarchy", row: TASK },
      { room: "work", view: "hierarchy" },
    ],
    [
      "the Contact list",
      { room: "contacts", view: "root" },
      { tab: "agenda" },
      { room: "contacts", view: "contacts" },
    ],
    [
      "an id the server would refuse",
      { room: "work", view: "project", id: "typed words" },
      {},
      { room: "work", view: "project" },
    ],
  ])("names %s", (_, entry, parts, body) => {
    expect(openViewOf(entry, parts)).toEqual(body);
  });

  it("is sent a second after a change, and again every minute while the page is seen", async () => {
    const view = render(<Page row={TASK} />);
    await wait(CHANGE_DELAY_MS - 1);
    expect(requests).toEqual([]);
    await wait(1);
    const first = {
      method: "PUT",
      body: {
        room: "work",
        view: "agenda",
        object: { kind: "task", id: TASK },
      },
    };
    expect(requests).toEqual([first]);

    view.rerender(<Page row={OTHER} />);
    await wait(CHANGE_DELAY_MS / 2);
    view.rerender(<Page row={TASK} />);
    await wait(CHANGE_DELAY_MS);
    // Back where it was within the second: nothing new to say.
    expect(requests).toEqual([first]);

    await wait(AGAIN_MS);
    expect(requests).toEqual([first, first]);
  });

  it("names the marked Tasks a second after the last of them, and none once they are cleared", async () => {
    const view = render(<Page />);
    await wait(CHANGE_DELAY_MS);
    view.rerender(<Page marked={[TASK]} />);
    await wait(CHANGE_DELAY_MS / 2);
    view.rerender(<Page marked={[TASK, OTHER, "typed words"]} />);
    await wait(CHANGE_DELAY_MS);
    view.rerender(<Page />);
    await wait(CHANGE_DELAY_MS);
    const plain = { room: "work", view: "agenda" };
    expect(requests.map((one) => one.body)).toEqual([
      plain,
      { ...plain, marked_task_ids: [TASK, OTHER] },
      plain,
    ]);
  });

  it("says a waiting change at once when the page is left, and no more while hidden", async () => {
    render(<Page />);
    hide(true);
    await wait(0);
    expect(requests.map((one) => one.method)).toEqual(["PUT"]);

    await wait(10 * AGAIN_MS);
    expect(requests).toHaveLength(1);
    hide(false);
    await wait(0);
    expect(requests.map((one) => one.method)).toEqual(["PUT", "PUT"]);
  });

  it("takes it back when the page in front is closed", async () => {
    render(<Page />);
    await wait(CHANGE_DELAY_MS);
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await wait(0);
    expect(requests.at(-1)).toEqual({ method: "DELETE", keepalive: true });
  });

  it("stops without a word when the session has ended, and says it again after a new sign-in", async () => {
    const view = render(<Page />);
    await wait(CHANGE_DELAY_MS);
    view.rerender(<Page live={false} />);
    await wait(AGAIN_MS);
    expect(requests.map((one) => one.method)).toEqual(["PUT"]);
    view.rerender(<Page />);
    await wait(CHANGE_DELAY_MS);
    expect(requests.map((one) => one.method)).toEqual(["PUT", "PUT"]);
  });

  it("is switched off at once from the keyboard, and stays off", async () => {
    // Testing Library looks for `jest` to move faked timers while userEvent waits.
    vi.stubGlobal("jest", {
      advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
    });
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    const view = render(<Page />);
    await wait(CHANGE_DELAY_MS);
    expect(theSwitch()).toHaveAttribute("aria-checked", "true");

    theSwitch().focus();
    await user.keyboard(" ");
    await wait(0);
    expect(theSwitch()).toHaveAttribute("aria-checked", "false");
    expect(requests.map((one) => one.method)).toEqual(["PUT", "DELETE"]);
    await wait(AGAIN_MS);
    view.unmount();

    // A page opened with it off takes back once more, and says nothing.
    render(<Page />);
    await wait(AGAIN_MS);
    expect(theSwitch()).toHaveAttribute("aria-checked", "false");
    expect(requests.map((one) => one.method)).toEqual([
      "PUT",
      "DELETE",
      "DELETE",
    ]);

    await user.click(theSwitch());
    await wait(CHANGE_DELAY_MS);
    expect(requests.at(-1)?.method).toBe("PUT");
    expect(requests).toHaveLength(4);
  });

  it("follows a switch made in another tab", async () => {
    render(<Page />);
    localStorage.setItem(OPEN_VIEW_CHOICE, "off");
    act(
      () =>
        void window.dispatchEvent(
          new StorageEvent("storage", { key: OPEN_VIEW_CHOICE }),
        ),
    );
    await wait(AGAIN_MS);
    expect(theSwitch()).toHaveAttribute("aria-checked", "false");
    expect(requests.map((one) => one.method)).toEqual(["DELETE"]);
  });
});
