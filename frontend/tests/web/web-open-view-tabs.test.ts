/**
 * Several tabs of one signed-in browser write the same row on the server. Each "tab" here is a reporter with a window
 * and a document of its own for events; they share this browser's storage, as tabs do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NavEntry } from "@/features/mcp-apps/nav-state";
import {
  AGAIN_MS,
  CHANGE_DELAY_MS,
  CLEAR_RETRY_MS,
  OpenViewReporter,
} from "@/web/open-view-reporter";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const LONG = 6 * 60_000;

let requests: string[];
let statuses: number[];
let focused: boolean;
let visibility: DocumentVisibilityState;
const stops: (() => void)[] = [];

beforeEach(() => {
  requests = [];
  statuses = [];
  focused = true;
  visibility = "visible";
  localStorage.clear();
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
    const body = init.body
      ? (JSON.parse(init.body as string) as { object?: { id?: string } })
      : undefined;
    const task = body?.object?.id === A ? " A" : body ? " B" : "";
    requests.push(`${init.method}${task}`);
    return Promise.resolve(
      new Response(null, { status: statuses.shift() ?? 204 }),
    );
  });
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A tab showing one Task. `focus` is whether it has the focus when it is loaded. */
function tab(id: string, { focus = true } = {}) {
  focused = focus;
  const win = new EventTarget();
  const doc = new EventTarget();
  const onWindow = vi
    .spyOn(window, "addEventListener")
    .mockImplementation((...args) => win.addEventListener(...args));
  const onDocument = vi
    .spyOn(document, "addEventListener")
    .mockImplementation((...args) => doc.addEventListener(...args));
  const reporter = new OpenViewReporter();
  const entry: NavEntry = { room: "work", view: "task", id };
  reporter.setEntry(entry);
  const stop = reporter.run();
  onWindow.mockRestore();
  onDocument.mockRestore();
  stops.push(stop);
  return {
    reporter,
    stop,
    does: (event: string) => win.dispatchEvent(new Event(event)),
    /** Hidden or shown: the state is this tab's only while it is told. */
    turns(state: DocumentVisibilityState) {
      visibility = state;
      doc.dispatchEvent(new Event("visibilitychange"));
      visibility = "visible";
    },
  };
}

describe("what is open, with several tabs", () => {
  it("is said by the tab that last had the focus, at once, and by no other", async () => {
    const a = tab(A);
    await wait(CHANGE_DELAY_MS);
    tab(B);
    await wait(CHANGE_DELAY_MS);
    expect(requests).toEqual(["PUT A", "PUT B"]);

    // A click in the first window that changes nothing there.
    requests.length = 0;
    a.does("focus");
    await wait(0);
    expect(requests).toEqual(["PUT A"]);

    await wait(3 * AGAIN_MS);
    expect(requests).toEqual(["PUT A", "PUT A", "PUT A", "PUT A"]);
  });

  it("is taken over by a press in a window that had the focus from the start", async () => {
    const a = tab(A);
    tab(B);
    await wait(CHANGE_DELAY_MS);
    requests.length = 0;

    a.does("pointerdown");
    await wait(0);
    a.does("keydown");
    await wait(0);

    expect(requests).toEqual(["PUT A"]);
  });

  it("is not said by a tab that has never had the focus", async () => {
    tab(A);
    tab(B, { focus: false });
    await wait(AGAIN_MS + CHANGE_DELAY_MS);
    expect(new Set(requests)).toEqual(new Set(["PUT A"]));
  });

  it("is not cleared by a tab behind that is hidden or closed", async () => {
    const b = tab(B);
    tab(A);
    await wait(CHANGE_DELAY_MS);
    requests.length = 0;

    b.turns("hidden");
    await wait(LONG);
    b.does("pagehide");
    await wait(0);

    expect(requests).not.toContain("DELETE");
    expect(new Set(requests)).toEqual(new Set(["PUT A"]));
  });

  it("is not cleared while hidden, and is cleared when its own tab is closed, seen or not", async () => {
    const a = tab(A);
    await wait(CHANGE_DELAY_MS);
    a.turns("hidden");
    await wait(LONG);
    expect(requests).not.toContain("DELETE");

    visibility = "hidden";
    a.does("pagehide");
    await wait(0);
    expect(requests.at(-1)).toBe("DELETE");
  });

  it("is said without storage only while the window has the focus", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    tab(A);
    await wait(CHANGE_DELAY_MS);
    expect(requests).toEqual(["PUT A"]);

    focused = false;
    await wait(3 * AGAIN_MS);
    expect(requests).toEqual(["PUT A"]);
    focused = true;
    await wait(AGAIN_MS);
    expect(requests).toEqual(["PUT A", "PUT A"]);
  });

  it("asks again when the clearing at switch-off fails, until it is done", async () => {
    const a = tab(A);
    await wait(CHANGE_DELAY_MS);
    requests.length = 0;
    statuses = [503, 500];

    a.stop();
    a.reporter.clear();
    await wait(LONG);

    expect(requests).toEqual(["DELETE", "DELETE", "DELETE"]);
  });

  it("gives up clearing after a few times, and not while it is switched on again", async () => {
    const a = tab(A);
    await wait(CHANGE_DELAY_MS);
    requests.length = 0;
    statuses = [503, 503, 503, 503, 503, 503];

    a.stop();
    a.reporter.clear();
    await wait(LONG);
    expect(requests).toHaveLength(1 + CLEAR_RETRY_MS.length);

    requests.length = 0;
    statuses = [503];
    a.reporter.clear();
    await wait(0);
    stops.push(a.reporter.run());
    await wait(AGAIN_MS - 1);
    expect(requests.filter((one) => one === "DELETE")).toHaveLength(1);
  });
});
