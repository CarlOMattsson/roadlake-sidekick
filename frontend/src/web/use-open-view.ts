/** The owner's choice whether Claude may see what is open, remembered in this browser, and the reporting it allows. */
import { useCallback, useEffect, useState } from "react";

import { OpenViewReporter } from "./open-view-reporter";

export const OPEN_VIEW_CHOICE = "sidekick-web-open-view";

/** On unless the owner switched it off. */
function chosen(): boolean {
  try {
    return localStorage.getItem(OPEN_VIEW_CHOICE) !== "off";
  } catch {
    return true;
  }
}

/** `live`: signed in. */
export function useOpenView(live: boolean) {
  const [reporter] = useState(() => new OpenViewReporter());
  const [shared, setShared] = useState(chosen);

  useEffect(() => {
    if (!live) return undefined;
    if (shared) return reporter.run();
    // Also when a page is opened with it off: an earlier clearing may not have arrived.
    reporter.clear();
    return undefined;
  }, [reporter, shared, live]);

  // Switched in another tab of this browser.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === OPEN_VIEW_CHOICE) setShared(chosen());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const share = useCallback((next: boolean) => {
    try {
      if (next) localStorage.removeItem(OPEN_VIEW_CHOICE);
      else localStorage.setItem(OPEN_VIEW_CHOICE, "off");
    } catch {
      // Without storage the choice holds as long as the page.
    }
    setShared(next);
  }, []);

  return { reporter, shared, share };
}
