import { useLayoutEffect, useReducer, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

export type AppRoot = { render(view: ReactNode): void; unmount(): void };

/**
 * A root that renders once and then only changes what its one component shows. Preact, which ships in the bundle, keeps
 * the count of `useId` on the root of a render call and hands it on to the next call only every other time (`_mask` in
 * preact/hooks): from the third `root.render` a new part could get the id of one already drawn, and `aria-labelledby`
 * then named a section after a menu. A view is drawn before `render` returns, as Preact's own `render` does.
 */
export function createAppRoot(node: Element): AppRoot {
  const root = createRoot(node);
  let view: ReactNode = null;
  // Set with the first commit. Until then the component has not drawn, and it reads the newest view when it does.
  let redraw: (() => void) | undefined;
  function App() {
    const [, count] = useReducer((drawn: number) => drawn + 1, 0);
    useLayoutEffect(() => {
      redraw = count;
      return () => {
        redraw = undefined;
      };
    }, []);
    return <>{view}</>;
  }
  return {
    render(next) {
      view = next;
      if (redraw) flushSync(redraw);
      else root.render(<App />);
    },
    unmount: () => root.unmount(),
  };
}
