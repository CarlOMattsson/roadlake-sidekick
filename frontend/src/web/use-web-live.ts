/**
 * Keeps the rooms current while Claude works beside the page: `poll_changes` every three seconds while the page is seen,
 * at once when the window takes the focus. A change that this page did not make itself lets the rooms read again, in
 * place: the focus, the scroll and what is being typed stay (`onNews`). The review polls for itself (use-triage-live.ts),
 * so this one rests while it is shown.
 */
import { useCallback, useRef } from "react";

import { useShownPoller } from "@/features/mcp-apps/use-shown-poller";
import type { ToolResults } from "@/lib/mcp/tool-results.generated";
import type { WebRoomTransport } from "./web-transport";

export const WEB_POLL_MS = 3_000;

export function useWebLive(
  transport: WebRoomTransport,
  live: boolean,
  onNews: () => void,
): void {
  // Kept while the poll rests, so what changed meanwhile is news when it starts again.
  const cursor = useRef<string | undefined>(undefined);
  const tick = useCallback(async (): Promise<"news" | "calm"> => {
    const since = cursor.current;
    const news = await transport.call<ToolResults["poll_changes"]>(
      "poll_changes",
      since === undefined ? {} : { cursor: since },
    );
    cursor.current = news.cursor;
    const others = transport.own.others(news.ids);
    if (!news.resync && others.length === 0) return "calm";
    onNews();
    return "news";
  }, [transport, onNews]);
  useShownPoller(live, tick, WEB_POLL_MS);
}
