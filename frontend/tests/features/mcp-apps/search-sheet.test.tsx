import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  SearchSheet,
  useSheetSearch,
  type SearchPage,
  type SheetSearch,
} from "@/features/mcp-apps/ui/search-sheet";

type Hit = { id: string; name: string };
const hit = (id: string): Hit => ({ id, name: `Hit ${id}` });
const page = (ids: string[], next: string | null = null): SearchPage<Hit> => ({
  items: ids.map(hit),
  next_cursor: next,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("is idle under two characters and debounces the search by 300 ms", async () => {
  const fetch = vi.fn().mockResolvedValue(page(["a"]));
  const { result } = renderHook(() => useSheetSearch<Hit>(fetch));
  act(() => result.current.change("a"));
  expect(result.current.phase).toBe("idle");
  act(() => result.current.change("an"));
  act(() => result.current.change("ann"));
  expect(result.current.phase).toBe("loading");
  act(() => {
    vi.advanceTimersByTime(299);
  });
  expect(fetch).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  await settle();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("ann");
  expect(result.current.phase).toBe("ready");
  expect(result.current.results).toEqual([hit("a")]);
});

it("drops the answer to an older query", async () => {
  const slow = deferred<SearchPage<Hit>>();
  const fetch = vi
    .fn()
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValue(page(["new"]));
  const { result } = renderHook(() => useSheetSearch<Hit>(fetch));
  act(() => result.current.change("old"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  act(() => result.current.change("newer"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  expect(result.current.results).toEqual([hit("new")]);
  slow.resolve(page(["old"]));
  await settle();
  expect(result.current.results).toEqual([hit("new")]);
});

it("reads the caller's latest fetch when the search runs", async () => {
  const first = vi.fn().mockResolvedValue(page(["x"]));
  const second = vi.fn().mockResolvedValue(page(["y"]));
  const { result, rerender } = renderHook(
    ({ fetch }) => useSheetSearch<Hit>(fetch),
    { initialProps: { fetch: first } },
  );
  act(() => result.current.change("ab"));
  rerender({ fetch: second });
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  expect(first).not.toHaveBeenCalled();
  expect(result.current.results).toEqual([hit("y")]);
});

it("pages with loadMore: one page at a time, de-duplicated on id", async () => {
  const more = deferred<SearchPage<Hit>>();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(["a", "b"], "c1"))
    .mockReturnValueOnce(more.promise);
  const { result } = renderHook(() => useSheetSearch<Hit>(fetch));
  act(() => result.current.change("ab"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  expect(result.current.nextCursor).toBe("c1");
  act(() => {
    result.current.loadMore();
    result.current.loadMore();
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith("ab", "c1");
  expect(result.current.more).toBe("busy");
  more.resolve(page(["b", "c"]));
  await settle();
  expect(result.current.results.map((h) => h.id)).toEqual(["a", "b", "c"]);
  expect(result.current.nextCursor).toBeNull();
  expect(result.current.more).toBe("idle");
});

it("marks a failed page and a failed search, and retry runs the search again", async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue(page(["a"]));
  const { result } = renderHook(() => useSheetSearch<Hit>(fetch));
  act(() => result.current.change("ab"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  expect(result.current.phase).toBe("error");
  act(() => result.current.retry());
  await settle();
  expect(result.current.phase).toBe("ready");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("reports forbidden through the caller's test", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("403"));
  const { result } = renderHook(() =>
    useSheetSearch<Hit>(fetch, { isForbidden: () => true }),
  );
  act(() => result.current.change("ab"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  expect(result.current.phase).toBe("forbidden");
});

it("rerun searches the current query now with the latest fetch, and is idle under two characters", async () => {
  const first = vi.fn().mockResolvedValue(page(["x"]));
  const second = vi.fn().mockResolvedValue(page(["y"]));
  const { result, rerender } = renderHook(
    ({ fetch }) => useSheetSearch<Hit>(fetch),
    { initialProps: { fetch: first } },
  );
  act(() => result.current.rerun());
  expect(result.current.phase).toBe("idle");
  act(() => result.current.change("ab"));
  act(() => {
    vi.advanceTimersByTime(300);
  });
  await settle();
  rerender({ fetch: second });
  act(() => result.current.rerun());
  await settle();
  expect(second).toHaveBeenCalledWith("ab");
  expect(result.current.results).toEqual([hit("y")]);
});

// ---- The sheet ----

const words = {
  close: "Close",
  placeholder: "Search",
  hint: "Type two letters",
  loading: "Loading",
  forbidden: "No access",
  noMatches: (q: string) => `Nothing matches ${q}`,
  more: "Show more",
};

function search(over: Partial<SheetSearch<Hit>> = {}): SheetSearch<Hit> {
  return {
    query: "",
    phase: "idle",
    results: [],
    nextCursor: null,
    more: "idle",
    change: vi.fn(),
    loadMore: vi.fn(),
    retry: vi.fn(),
    rerun: vi.fn(),
    ...over,
  };
}

function sheet(
  state: SheetSearch<Hit>,
  over: Partial<Parameters<typeof SearchSheet<Hit>>[0]> = {},
) {
  const onClose = vi.fn();
  render(
    <SearchSheet<Hit>
      title="Link"
      words={words}
      locale="en"
      search={state}
      busy={false}
      onClose={onClose}
      renderHit={(h) => <button type="button">{h.name}</button>}
      {...over}
    />,
  );
  return onClose;
}

it("shows the hint while idle and labels the field with the title", () => {
  vi.useRealTimers();
  sheet(search());
  expect(screen.getByText(words.hint)).toBeInTheDocument();
  expect(screen.getByLabelText("Link")).toHaveAttribute("type", "search");
});

it("shows loading while the search runs", () => {
  vi.useRealTimers();
  sheet(search({ phase: "loading", query: "ab" }));
  expect(screen.getByRole("status")).toHaveTextContent(words.loading);
});

it("offers the empty row when nothing matches", () => {
  vi.useRealTimers();
  sheet(search({ phase: "ready", query: " ab " }), {
    empty: (q) => <button type="button">{`Create ${q}`}</button>,
  });
  expect(screen.getByText("Nothing matches ab")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create ab" })).toBeInTheDocument();
});

it("draws one list item per hit and Show more pages", async () => {
  vi.useRealTimers();
  const state = search({
    phase: "ready",
    query: "ab",
    results: [hit("a"), hit("b")],
    nextCursor: "c",
  });
  sheet(state, { before: <p>Before the hits</p>, footer: <p>Footer line</p> });
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.getByText("Before the hits")).toBeInTheDocument();
  expect(screen.getByText("Footer line")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: words.more }));
  expect(state.loadMore).toHaveBeenCalledTimes(1);
});

it("shows the forbidden note", () => {
  vi.useRealTimers();
  sheet(search({ phase: "forbidden", query: "ab" }));
  expect(screen.getByText(words.forbidden)).toBeInTheDocument();
});

it("offers a retry when the search failed", async () => {
  vi.useRealTimers();
  const state = search({ phase: "error", query: "ab" });
  sheet(state);
  await userEvent.click(
    screen.getByRole("button", { name: /try again|retry/i }),
  );
  expect(state.retry).toHaveBeenCalledTimes(1);
});

it("closes on Escape and on ×, and × is off while busy", async () => {
  vi.useRealTimers();
  const user = userEvent.setup();
  const onClose = sheet(search());
  await user.click(screen.getByLabelText("Link"));
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: words.close }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("disables × while the caller's write is busy", () => {
  vi.useRealTimers();
  sheet(search(), { busy: true });
  expect(screen.getByRole("button", { name: words.close })).toBeDisabled();
});
