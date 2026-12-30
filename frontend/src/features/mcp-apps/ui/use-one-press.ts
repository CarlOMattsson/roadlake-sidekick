import { useEffect } from "react";

/**
 * A key held down on a button presses it once in `root`. The browser presses it again for every repeat, and the focus
 * may by then stand on the next question: a key that is held answers no more than the one it was pressed for.
 */
export function useOnePress(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return undefined;
    const drop = (event: KeyboardEvent) => {
      if (
        event.repeat &&
        event.key === "Enter" &&
        (event.target as Element).closest("button")
      )
        event.preventDefault();
    };
    root.addEventListener("keydown", drop);
    return () => root.removeEventListener("keydown", drop);
  }, [root]);
}
