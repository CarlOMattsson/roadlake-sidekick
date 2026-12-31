/**
 * The browser's Back goes one layer back in the rooms, as the shell's own Back does, and leaves the page only from a
 * room's root. The address does not change between layers, so one entry of the history stands in for them all: it is
 * put there at the owner's first press or key (a browser passes by an entry that no one asked for), and again after
 * each Back the rooms took.
 */
import { useCallback, useEffect, useRef } from "react";

type BackHandler = () => boolean;
const LAYER = { sidekick: "layer" };

/** Give the result to the shell as `registerBack`. */
export function useBrowserBack(): (handler: BackHandler | undefined) => void {
  const back = useRef<BackHandler | undefined>(undefined);
  useEffect(() => {
    let armed = false;
    const arm = () => {
      if (armed) return;
      armed = true;
      window.history.pushState(LAYER, "");
    };
    const onPop = () => {
      // A sign-in link pasted in the address changes only the part after #: no one went back.
      if (!armed || window.location.hash) return;
      armed = false;
      if (back.current?.()) arm();
      else window.history.back();
    };
    window.addEventListener("pointerdown", arm);
    window.addEventListener("keydown", arm);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("pointerdown", arm);
      window.removeEventListener("keydown", arm);
      window.removeEventListener("popstate", onPop);
    };
  }, []);
  return useCallback((handler) => {
    back.current = handler;
  }, []);
}
