import { useCallback, useRef, useState } from "react";

import { useRead, type Read } from "../mcp-apps/ui/use-read";
import type { LibraryList, LibraryRow, LibraryView } from "./contract";
import type { LibraryTransport } from "./transport";

/** One view of the library, page by page. */
export type ListState = {
  read: Read<LibraryList>;
  /** The rows of every page read so far. */
  rows: LibraryRow[];
  /** More rows wait on the server; `more` says how the last ask for them went. */
  hasMore: boolean;
  more: "idle" | "busy" | "failed";
  loadMore: () => void;
  retry: () => void;
};

type Pages = {
  of: LibraryList;
  rows: LibraryRow[];
  cursor: string | null;
};

/**
 * Reads `view` (narrowed to `topicId`) and its next pages. A new topic or `refreshKey` reads the first page again in
 * place: the pages after it belong to the answer they followed, so they go when a new one comes. Nothing is read until
 * `wanted`.
 */
export function useLibraryList(
  api: LibraryTransport,
  view: LibraryView,
  topicId: string | undefined,
  refreshKey: number,
  wanted = true,
): ListState {
  const read = useCallback(
    () => api.list(view, topicId ? { topicId } : {}),
    [api, view, topicId],
  );
  const [state, retry] = useRead(wanted ? read : undefined, refreshKey);
  const first = state.phase === "ready" ? state.value : undefined;
  const [pages, setPages] = useState<Pages>();
  const [more, setMore] = useState<ListState["more"]>("idle");
  const running = useRef<LibraryList | undefined>(undefined);
  const after = pages && pages.of === first ? pages : undefined;
  const cursor = after ? after.cursor : (first?.next_cursor ?? null);

  function loadMore() {
    if (!first || !cursor || running.current === first) return;
    const of = first;
    running.current = of;
    setMore("busy");
    api
      .list(view, { cursor, ...(topicId ? { topicId } : {}) })
      .then(
        (page) => {
          setPages({
            of,
            rows: [...(after?.rows ?? []), ...page.items],
            cursor: page.next_cursor,
          });
          setMore("idle");
        },
        () => setMore("failed"),
      )
      .finally(() => {
        running.current = undefined;
      });
  }

  const rows = [...(first?.items ?? []), ...(after?.rows ?? [])];
  return {
    read: state,
    // A row that moved between two pages is listed once.
    rows: rows.filter(
      (row, index) => rows.findIndex((other) => other.id === row.id) === index,
    ),
    hasMore: cursor !== null,
    more,
    loadMore,
    retry,
  };
}
