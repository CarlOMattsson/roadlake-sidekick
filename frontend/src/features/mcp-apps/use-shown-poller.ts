import { useCallback, useEffect, useRef, useState } from "react";

import { createPoller, type Poller, type PollTick } from "./poller";

/** Whether a document is shown (not a background tab). */
function documentShown(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
}

/**
 * Runs `tick` at the poller's pace while `live` is true and the document is shown, and at once when the window takes the
 * focus. The poller lives while the room is live; a new one starts at the base pace. `tick` must be stable.
 */
export function useShownPoller(
  live: boolean,
  tick: PollTick,
  paceMs?: number,
): Pick<Poller, "kick" | "touch"> {
  const poller = useRef<Poller | null>(null);
  const [shown, setShown] = useState(documentShown);
  useEffect(() => {
    const onVisibility = () => setShown(documentShown());
    const onFocus = () => poller.current?.kick();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const running = live && shown;
  useEffect(() => {
    if (!running) return undefined;
    const started = createPoller({ tick, paceMs });
    poller.current = started;
    started.start();
    return () => {
      started.stop();
      poller.current = null;
    };
  }, [running, tick, paceMs]);

  const kick = useCallback(() => poller.current?.kick(), []);
  const touch = useCallback(() => poller.current?.touch(), []);
  return { kick, touch };
}
